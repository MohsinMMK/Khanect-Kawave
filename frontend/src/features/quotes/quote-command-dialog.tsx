import { useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import { fetchSettings } from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { moneyEqual } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { qatarWallToUtc, utcToQatarWall } from "@/lib/qatar"
import type { QuoteRevision } from "@/lib/quote-approval"
import { businessQueryKey } from "@/lib/session-runtime"
import type { SalesWorkItem, ShopSettings } from "@/lib/types"
import { defaultQuoteValidUntil } from "./quote-issue-defaults"
import { quoteRevisionKey } from "./use-quote-revision"
import type {
  QuoteCommandAction,
  QuoteOperation,
  QuoteRevisionCommandState,
} from "./use-quote-revision-command"

const TITLES: Record<QuoteCommandAction, string> = {
  issue: "Issue detailed quotation",
  send: "Send quotation for approval",
  accept: "Accept this revision",
  revise: "Revise this quotation",
}

const DESCRIPTIONS: Record<QuoteCommandAction, string> = {
  issue:
    "Issue freezes the reviewed business, customer, lines and terms. It does not post stock or accounting.",
  send: "Queue an email with this exact revision and PDF. A queued response does not mean the recipient has received it.",
  accept:
    "Record staff acceptance of this immutable offer. Acceptance does not reserve stock, record payment or post a sale.",
  revise:
    "Reopen the work for a new revision. Old approval links become obsolete and a changed offer requires renewed acceptance.",
}

const CONFIRM: Record<QuoteCommandAction, string> = {
  issue: "Issue revision",
  send: "Queue approval email",
  accept: "Confirm acceptance",
  revise: "Confirm revision",
}

/**
 * Review dialog for one detailed quotation command. `work` must be the
 * freshly loaded record (version and revalidation tokens) when issuing.
 */
type QuoteCommandProps = {
  work: SalesWorkItem
  quote: QuoteRevision | undefined
  action: QuoteCommandAction | null
  onActionChange: (action: QuoteCommandAction | null) => void
  command: QuoteRevisionCommandState
  /** Reloads the saved work into the cache. */
  onChanged: () => Promise<void>
  /** Reloads the current revision; resolves with any read error. */
  refetchRevision: () => Promise<{ error: unknown }>
  /** Shows a page-level notice (for example a recorded-but-stale action). */
  onNotice: (notice: string) => void
}

export function QuoteCommandDialog(props: QuoteCommandProps) {
  const { action, command, onActionChange } = props
  return (
    <Dialog
      open={Boolean(action)}
      onOpenChange={(open) => {
        if (!open && !command.frozen) onActionChange(null)
      }}
    >
      <DialogContent>
        {action ? (
          <QuoteCommandForm key={action} {...props} action={action} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function initialExpiry(
  action: QuoteCommandAction,
  quote: QuoteRevision | undefined,
  settings: ShopSettings | undefined
): string {
  if (action === "send" && quote)
    return utcToQatarWall(new Date(quote.expires_at))
  return defaultQuoteValidUntil(
    action === "issue" ? settings?.quote_validity_days : null
  )
}

/** Default offered terms from Invoices & quotes, for a new issue only. */
function initialTerms(
  action: QuoteCommandAction,
  settings: ShopSettings | undefined
): string {
  return action === "issue" ? (settings?.quote_default_terms ?? "") : ""
}

/** The entered Qatar wall time as an instant, or null when invalid. */
function qatarExpiry(wall: string): Date | null {
  try {
    return new Date(qatarWallToUtc(wall))
  } catch {
    return null
  }
}

/** One open command's fields; remounted (and reset) for each action. */
function QuoteCommandForm({
  work,
  quote,
  action,
  onActionChange,
  command,
  onChanged,
  refetchRevision,
  onNotice,
}: QuoteCommandProps & { action: QuoteCommandAction }) {
  const client = useQueryClient()
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const [expires, setExpires] = useState(() =>
    initialExpiry(action, quote, settings.data)
  )
  const [terms, setTerms] = useState(() => initialTerms(action, settings.data))
  // Defaults apply until the user edits the field, including when settings
  // arrive after the dialog opened.
  const edited = useRef({ expires: false, terms: false, paper: false })
  const settingsData = settings.data
  useEffect(() => {
    if (!settingsData) return
    if (!edited.current.expires)
      setExpires(initialExpiry(action, quote, settingsData))
    if (!edited.current.terms) setTerms(initialTerms(action, settingsData))
    if (!edited.current.paper && settingsData.document_paper_default)
      setPaper(settingsData.document_paper_default)
    // Only when settings first arrive or change, never on other renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsData])
  const defaultTerms =
    action === "issue" ? settingsData?.quote_default_terms?.trim() : undefined
  const validityDays =
    action === "issue" ? settingsData?.quote_validity_days : null
  const [reference, setReference] = useState("")
  const [priceAction, setPriceAction] = useState<"keep" | "refresh">("keep")
  const [reason, setReason] = useState("")
  const [email, setEmail] = useState(
    () => quote?.snapshot.customer?.email ?? ""
  )
  const [name, setName] = useState("")
  const [paper, setPaper] = useState<"a4" | "a5" | "thermal">(
    () => settings.data?.document_paper_default ?? "a4"
  )
  const [validation, setValidation] = useState<string | null>(null)
  const keepNet = work.keep_preview?.net ?? work.total
  const refreshNet = work.refresh_preview?.net
  const showPriceChoice = Boolean(
    work.refresh_preview &&
    work.refresh_revalidation_token &&
    refreshNet &&
    !moneyEqual(keepNet, refreshNet)
  )
  const chosenPriceAction = showPriceChoice ? priceAction : "keep"
  const issueLabel = quote ? CONFIRM.issue : "Issue quote"

  async function resultChanged(
    result: Awaited<ReturnType<typeof command.run>>
  ) {
    if (!result) return
    if ("delivery_status" in result)
      toast.success(
        `Delivery ${result.delivery_status}. Provider acceptance and inbox receipt are separate states.`
      )
    else if ("accepted_at" in result)
      toast.success(
        "Revision accepted. Convert to invoice to post the actual sale."
      )
    else if ("snapshot" in result) {
      client.setQueryData(quoteRevisionKey(work.id), result)
      toast.success("Detailed revision issued. No stock or accounting posted.")
    } else
      toast.success(
        "Revision reopened for a new reviewed offer. Earlier approval links are obsolete."
      )
    onActionChange(null)
    await client.invalidateQueries({
      queryKey: businessQueryKey(["quote-deliveries", work.id]),
    })
    try {
      await onChanged()
      if (!("snapshot" in result)) {
        const latest = await refetchRevision()
        if (latest.error) throw latest.error
      }
    } catch {
      onNotice(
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
    let operation: QuoteOperation
    if (action === "issue") {
      const date = qatarExpiry(expires)
      const revalidation =
        chosenPriceAction === "refresh"
          ? (work.refresh_revalidation_token ?? work.revalidation_token)
          : work.revalidation_token
      if (!date || date.getTime() <= Date.now() || !revalidation) {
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
          price_action: chosenPriceAction,
          expires_at: date.toISOString(),
          terms: terms.trim() || null,
          customer_reference: reference.trim() || null,
        },
      }
    } else {
      if (!quote) return
      if (action === "send") {
        const date = qatarExpiry(expires)
        if (
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
          !date ||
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
    <>
      <DialogHeader>
        <DialogTitle>{TITLES[action]}</DialogTitle>
        <DialogDescription>{DESCRIPTIONS[action]}</DialogDescription>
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
              const latest = await refetchRevision()
              if (!latest.error) {
                command.reviewed()
                onActionChange(null)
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
      <fieldset disabled={command.frozen} className="flex flex-col gap-4">
        <FieldGroup density="form-compact">
          {action === "issue" || action === "send" ? (
            <Field>
              <FieldLabel htmlFor="quote-expiry">
                {action === "send" ? "Approval link expires" : "Valid until"}{" "}
                (Qatar time)
              </FieldLabel>
              <Input
                id="quote-expiry"
                type="datetime-local"
                value={expires}
                onChange={(event) => {
                  edited.current.expires = true
                  setExpires(event.target.value)
                }}
              />
              {validityDays ? (
                <FieldDescription>
                  Prefilled from the {validityDays}-day quote validity in
                  Invoices & quotes settings.
                </FieldDescription>
              ) : null}
            </Field>
          ) : null}
          {action === "issue" ? (
            <>
              {showPriceChoice ? (
                <Field>
                  <Label id="quote-pricing-label">Reviewed prices</Label>
                  <RadioGroup
                    aria-labelledby="quote-pricing-label"
                    value={priceAction}
                    onValueChange={(value) => {
                      if (value === "keep" || value === "refresh")
                        setPriceAction(value)
                    }}
                  >
                    <PriceChoice
                      value="keep"
                      label="Keep captured prices"
                      net={work.keep_preview?.net ?? work.total}
                    />
                    <PriceChoice
                      value="refresh"
                      label="Use refreshed prices"
                      net={work.refresh_preview?.net ?? work.total}
                    />
                  </RadioGroup>
                </Field>
              ) : (
                <p className="text-sm">
                  Total to issue · <MoneyText value={keepNet} />
                </p>
              )}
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
                  aria-describedby={
                    defaultTerms ? "quote-terms-default" : undefined
                  }
                  onChange={(event) => {
                    edited.current.terms = true
                    setTerms(event.target.value)
                  }}
                />
                {defaultTerms ? (
                  <FieldDescription id="quote-terms-default">
                    {terms.trim() === defaultTerms
                      ? "Default terms from Invoices & quotes settings. Edit or clear them for this quotation."
                      : "Edited for this quotation. The default terms in settings are unchanged."}
                  </FieldDescription>
                ) : null}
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
                    if (["a4", "a5", "thermal"].includes(event.target.value)) {
                      edited.current.paper = true
                      setPaper(event.target.value as typeof paper)
                    }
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
          onClick={() => onActionChange(null)}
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
                ? issueLabel
                : CONFIRM[action]}
        </Button>
      </DialogFooter>
    </>
  )
}

function PriceChoice({
  value,
  label,
  net,
}: {
  value: "keep" | "refresh"
  label: string
  net: string
}) {
  const id = `quote-price-${value}`
  return (
    <div className="flex items-center gap-3">
      <RadioGroupItem id={id} value={value} />
      <Label htmlFor={id}>
        {label} · <MoneyText value={net} />
      </Label>
    </div>
  )
}
