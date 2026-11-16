import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { DateTimePickerField } from "@/components/date-time-picker-field"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import { RecipientEmailInput } from "@/features/documents/recipient-email-input"
import { fetchSettings } from "@/lib/api"
import { deliveryStatusLabel } from "@/lib/document-delivery"
import { newIdempotencyKey } from "@/lib/idempotency"
import { moneyEqual } from "@/lib/money"
import {
  UNCERTAIN_OUTCOME_MESSAGE,
  UNCERTAIN_SEND_MESSAGE,
} from "@/lib/plain-messages"
import { keys } from "@/lib/query-keys"
import { shopWallToUtc, utcToShopWall } from "@/lib/shop-time"
import type { QuoteRevision } from "@/lib/quote-approval"
import { businessQueryKey } from "@/lib/session-runtime"
import type { SalesWorkItem } from "@/lib/types"
import { offerExpiry, type QuoteOffer } from "./quote-offer"
import { quoteRevisionKey } from "./use-quote-revision"
import type {
  QuoteCommandAction,
  QuoteOperation,
  QuoteRevisionCommandState,
} from "./use-quote-revision-command"

const TITLES: Record<QuoteCommandAction, string> = {
  issue: "Send quote",
  send: "Send quote for approval",
  accept: "Mark as accepted",
  revise: "Edit quote",
}

const CONFIRM: Record<QuoteCommandAction, string> = {
  issue: "Send quote",
  send: "Email approval link",
  accept: "Mark as accepted",
  revise: "Edit quote",
}

/**
 * Confirm dialog for one detailed quotation command. `work` must be the
 * freshly loaded record (version and revalidation tokens) when issuing.
 */
type QuoteCommandProps = {
  work: SalesWorkItem
  /** Validity, terms and reference from the editor, used when issuing. */
  offer?: QuoteOffer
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

/** The quote's own validity, prefilled as the approval link's expiry. */
function initialLinkExpiry(quote: QuoteRevision | undefined): string {
  return quote ? utcToShopWall(new Date(quote.expires_at)) : ""
}

/** The entered shop wall time as an instant, or null when invalid. */
function shopExpiry(wall: string): Date | null {
  try {
    return new Date(shopWallToUtc(wall))
  } catch {
    return null
  }
}

/** One open command's fields; remounted (and reset) for each action. */
function QuoteCommandForm({
  work,
  offer,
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
  const [expires, setExpires] = useState(() => initialLinkExpiry(quote))
  const [priceAction, setPriceAction] = useState<"keep" | "refresh">("keep")
  const [reason, setReason] = useState("")
  const [email, setEmail] = useState(
    () => quote?.snapshot.customer?.email ?? ""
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

  async function resultChanged(
    result: Awaited<ReturnType<typeof command.run>>
  ) {
    if (!result) return
    if ("delivery_status" in result)
      toast.success(
        `${deliveryStatusLabel({ status: result.delivery_status })}.`
      )
    else if ("accepted_at" in result) toast.success("Quote accepted.")
    else if ("snapshot" in result) {
      client.setQueryData(quoteRevisionKey(work.id), result)
      toast.success("Quote sent.")
    } else toast.success("Quote reopened for editing.")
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
        "Done, but we couldn't reload the quote. Reload before your next step."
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
      const date = offer ? offerExpiry(offer.validUntil) : null
      const revalidation =
        chosenPriceAction === "refresh"
          ? (work.refresh_revalidation_token ?? work.revalidation_token)
          : work.revalidation_token
      if (!date || date.getTime() <= Date.now() || !revalidation) {
        setValidation(
          "Choose a future Valid until date and refresh the saved quote before sending."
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
          terms: offer?.terms.trim() || null,
          customer_reference: offer?.reference.trim() || null,
        },
      }
    } else {
      if (!quote) return
      if (action === "send") {
        const date = shopExpiry(expires)
        if (
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
          !date ||
          date.getTime() <= Date.now() ||
          date.getTime() > new Date(quote.expires_at).getTime()
        ) {
          setValidation(
            "Enter the recipient email and a future link expiry within the quote's validity."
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
            recipient_name: null,
            expires_at: date.toISOString(),
            selection: {
              template: "detailed",
              template_version: 1,
              paper: settings.data?.document_paper_default ?? "a4",
            },
          },
        }
      } else {
        if (!reason.trim()) {
          setValidation("Enter the reason for this action.")
          return
        }
        operation = {
          kind: action,
          body: {
            idempotency_key: newIdempotencyKey(`quote-${action}`),
            expected_version: quote.version,
            revision_id: quote.revision_id,
            snapshot_hash: quote.snapshot_hash,
            // The server keeps a reason on one line; typed line breaks become spaces.
            reason: reason.replace(/\s+/g, " ").trim(),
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
        <DialogDescription>{work.work_number}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          {command.error ? (
            <ErrorAlert
              error={command.error}
              recovery={
                command.needsReview
                  ? "Reload the quote and check the latest details before another action."
                  : command.uncertain
                    ? action === "issue" || action === "send"
                      ? UNCERTAIN_SEND_MESSAGE
                      : UNCERTAIN_OUTCOME_MESSAGE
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
                      : "The latest quote could not be loaded. Try again."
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
              {action === "issue" ? (
                showPriceChoice ? (
                  <Field>
                    <Label id="quote-pricing-label">Prices</Label>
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
                        label="Keep saved prices"
                        net={work.keep_preview?.net ?? work.total}
                      />
                      <PriceChoice
                        value="refresh"
                        label="Use current prices"
                        net={work.refresh_preview?.net ?? work.total}
                      />
                    </RadioGroup>
                  </Field>
                ) : (
                  <p className="text-sm">
                    Total · <MoneyText value={keepNet} />
                  </p>
                )
              ) : action === "send" ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="quote-recipient">
                      Recipient email
                    </FieldLabel>
                    <RecipientEmailInput
                      id="quote-recipient"
                      value={email}
                      partyId={work.party_id}
                      onChange={setEmail}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="quote-expiry">
                      Link expires (shop time)
                    </FieldLabel>
                    <DateTimePickerField
                      id="quote-expiry"
                      label="Link expires (shop time)"
                      externalLabel
                      value={expires}
                      onChange={setExpires}
                    />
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
        </div>
      </DialogPanel>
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
              ? "Try again"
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
