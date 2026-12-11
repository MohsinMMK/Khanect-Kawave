import { useEffect, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { WorkspaceTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { useCustomerLinkLocation } from "@/hooks/use-customer-link-location"
import {
  approveCustomerQuote,
  captureQuoteToken,
  clearQuoteToken,
  declineCustomerQuote,
  loadCustomerQuoteOnce,
  QUOTE_DECLINE_REASON_LIMIT,
  type CustomerQuote,
  type CustomerQuoteCommand,
  type CustomerQuoteDecline,
  type QuoteApprovalReceipt,
  type QuoteDeclineReceipt,
  type QuoteParty,
} from "@/lib/quote-approval"
import { fetchCustomerQuoteLogo } from "@/lib/api"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { newIdempotencyKey } from "@/lib/idempotency"
import { ApiRequestError } from "@/lib/http"
import { formatShop, formatShopDay } from "@/lib/shop-time"
import { formatMoneyIn } from "@/lib/money"
import { frozenDocumentAppearance } from "@/features/sales-documents/document-look"
import { PaperPreview } from "@/features/sales-documents/paper-preview"
import { QuoteRevisionPaper } from "@/features/quotes/quote-revision-paper"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { QuoteSnapshotView } from "./quote-snapshot"

/** Why approval is closed, in words a customer understands. */
function customerQuoteStateText(state: string): string {
  if (state === "accepted") return "is already accepted"
  if (state === "superseded") return "was replaced by a newer version"
  if (state === "cancelled") return "was cancelled"
  if (state === "declined") return "was declined"
  return "has expired"
}

/** True for the uniform "link unavailable" answer (invalid, expired, revoked). */
function linkUnavailable(failure: unknown): boolean {
  return failure instanceof ApiRequestError && failure.status === 404
}

/**
 * Object URL of the logo frozen in the bound revision, read with the link's
 * bearer token (never a staff cookie). Null while loading, when the revision
 * froze no logo, or when it cannot be read; the URL is revoked on change and
 * unmount.
 */
function useCustomerQuoteLogo(
  businessId: string,
  quoteId: string,
  token: string | null,
  revisionId: string | undefined,
  hasLogo: boolean
): string | null {
  const [logo, setLogo] = useState<{ key: string; url: string } | null>(null)
  // The token is cleared after accept/decline; the loaded logo stays.
  const tokenRef = useRef(token)
  useEffect(() => {
    tokenRef.current = token
  }, [token])
  const key = `${businessId}/${quoteId}/${revisionId ?? ""}`
  useEffect(() => {
    const bearer = tokenRef.current
    if (!bearer || !revisionId || !hasLogo) return
    const controller = new AbortController()
    let url: string | null = null
    fetchCustomerQuoteLogo(businessId, quoteId, bearer, controller.signal)
      .then((blob) => {
        if (!blob || controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setLogo({ key, url })
      })
      .catch(() => {
        // Branding is optional: the quotation stays readable without it.
      })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [businessId, quoteId, revisionId, hasLogo, key])
  return logo?.key === key ? logo.url : null
}

/** Frozen issuer identity from the quotation snapshot, used as page branding. */
function BusinessIdentity({
  business,
  logoSrc,
}: {
  business: QuoteParty
  logoSrc: string | null
}) {
  const contacts = [business.address, business.phone, business.email].filter(
    (value): value is string => Boolean(value?.trim())
  )
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {logoSrc ? (
        // Decorative: the business name follows as text.
        <img
          src={logoSrc}
          alt=""
          className="mb-2 h-auto max-h-16 w-auto max-w-48 self-start object-contain"
        />
      ) : null}
      <p className="text-lg font-medium break-words" dir="auto">
        {business.display_name}
      </p>
      {business.legal_name && business.legal_name !== business.display_name ? (
        <p className="text-sm break-words text-muted-foreground" dir="auto">
          {business.legal_name}
        </p>
      ) : null}
      {contacts.map((value, index) => (
        <p
          key={index}
          className="text-sm break-words whitespace-pre-line text-muted-foreground"
          dir="auto"
        >
          {value}
        </p>
      ))}
    </div>
  )
}

export function CustomerQuotePage({
  businessId,
  quoteId,
}: {
  businessId: string
  quoteId: string
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [token, setToken] = useState(captureQuoteToken)
  const [quote, setQuote] = useState<CustomerQuote | null>(null)
  useCustomerLinkLocation(quote?.location)
  const [error, setError] = useState<unknown>(null)
  const [unavailable, setUnavailable] = useState(!token)
  const [loading, setLoading] = useState(Boolean(token))
  const [attempt, setAttempt] = useState(0)
  const [signer, setSigner] = useState("")
  const [consent, setConsent] = useState(false)
  const [validation, setValidation] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<QuoteApprovalReceipt | null>(null)
  const [declineOpen, setDeclineOpen] = useState(false)
  const [declineReason, setDeclineReason] = useState("")
  const [declineReceipt, setDeclineReceipt] =
    useState<QuoteDeclineReceipt | null>(null)
  const signerInput = useRef<HTMLInputElement>(null)
  // Set by a command that met the uniform 404; the handler then retires the link.
  const linkLost = useRef(false)
  const command = useRetainedCommand(async (body: CustomerQuoteCommand) => {
    if (!token) throw new Error("Link unavailable.")
    try {
      return await approveCustomerQuote(businessId, quoteId, token, body)
    } catch (failure) {
      if (linkUnavailable(failure)) linkLost.current = true
      throw failure
    }
  }, true)
  const declineCommand = useRetainedCommand(
    async (body: CustomerQuoteDecline) => {
      if (!token) throw new Error("Link unavailable.")
      try {
        return await declineCustomerQuote(businessId, quoteId, token, body)
      } catch (failure) {
        if (linkUnavailable(failure)) linkLost.current = true
        throw failure
      }
    },
    true
  )
  const busy =
    command.pending ||
    command.uncertain ||
    declineCommand.pending ||
    declineCommand.uncertain
  useEffect(() => {
    if (!token) return
    let current = true
    void loadCustomerQuoteOnce(businessId, quoteId, token)
      .then((result) => {
        if (!current) return
        if (result.quote_id !== quoteId)
          throw new Error("This link does not match the quote.")
        setQuote(result)
        setLoading(false)
        setError(null)
      })
      .catch((failure) => {
        if (!current) return
        setLoading(false)
        if (
          failure instanceof ApiRequestError &&
          [400, 401, 403, 404, 410].includes(failure.status)
        ) {
          clearQuoteToken()
          setToken(null)
          setUnavailable(true)
        } else setError(failure)
      })
    return () => {
      current = false
    }
  }, [businessId, quoteId, token, attempt])

  /** Retires the link after the server reported it unavailable. */
  function retireLostLink() {
    if (!linkLost.current) return false
    linkLost.current = false
    clearQuoteToken()
    setToken(null)
    setUnavailable(true)
    setDeclineOpen(false)
    return true
  }

  async function reloadForReview() {
    if (!token) return null
    try {
      const latest = await loadCustomerQuoteOnce(businessId, quoteId, token)
      setQuote(latest)
      return latest
    } catch (failure) {
      if (linkUnavailable(failure)) {
        clearQuoteToken()
        setToken(null)
        setUnavailable(true)
      } else setError(failure)
      return null
    }
  }

  async function approve() {
    if (!quote?.recipient_email || !token) return
    if (!command.uncertain && (!signer.trim() || !consent)) {
      setValidation(
        !signer.trim()
          ? "Enter your name."
          : "Read the statement and tick the box to agree."
      )
      if (!signer.trim()) signerInput.current?.focus()
      else document.getElementById("customer-quote-consent")?.focus()
      return
    }
    setValidation(null)
    const result = command.uncertain
      ? await command.retry()
      : await command.run({
          idempotency_key: newIdempotencyKey("customer-quote-approve"),
          expected_version: quote.version,
          revision_id: quote.revision_id,
          snapshot_hash: quote.snapshot_hash,
          recipient_email: quote.recipient_email,
          signer_name: signer.trim(),
          consent: true,
          consent_version: quote.consent_version,
        })
    if (!result) {
      retireLostLink()
      return
    }
    if (
      result.business_id !== businessId ||
      result.quote_id !== quoteId ||
      result.revision_id !== quote.revision_id ||
      result.snapshot_hash !== quote.snapshot_hash
    ) {
      setError(
        new Error(
          "We couldn't confirm your answer. Open the link again to check."
        )
      )
      return
    }
    clearQuoteToken()
    setToken(null)
    setReceipt(result)
  }

  async function decline() {
    if (!quote?.recipient_email || !token) return
    const reason = declineReason.trim()
    const result = declineCommand.uncertain
      ? await declineCommand.retry()
      : await declineCommand.run({
          idempotency_key: newIdempotencyKey("customer-quote-decline"),
          expected_version: quote.version,
          revision_id: quote.revision_id,
          snapshot_hash: quote.snapshot_hash,
          recipient_email: quote.recipient_email,
          reason: reason || null,
        })
    if (!result) {
      retireLostLink()
      return
    }
    if (
      result.business_id !== businessId ||
      result.quote_id !== quoteId ||
      result.revision_id !== quote.revision_id ||
      result.snapshot_hash !== quote.snapshot_hash
    ) {
      setDeclineOpen(false)
      setError(
        new Error(
          "We couldn't confirm your answer. Open the link again to check."
        )
      )
      return
    }
    clearQuoteToken()
    setToken(null)
    setDeclineOpen(false)
    setDeclineReceipt(result)
  }

  const pending =
    quote?.state === "pending" && new Date(quote.expires_at).getTime() > now
  // A link shared on WhatsApp or copied is view-only: only the emailed link
  // can accept or decline.
  const open = pending && quote.can_respond && Boolean(quote.recipient_email)
  const logoSrc = useCustomerQuoteLogo(
    businessId,
    quoteId,
    token,
    quote?.revision_id,
    Boolean(
      (
        quote?.snapshot.issuer_presentation ??
        quote?.render_document?.issuer_presentation
      )?.logo
    )
  )

  return (
    <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6">
      <meta name="referrer" content="no-referrer" />
      <header className="flex min-w-0 flex-col gap-4">
        {quote ? (
          <BusinessIdentity
            business={quote.snapshot.business}
            logoSrc={logoSrc}
          />
        ) : null}
        <WorkspaceTitle>Review quote</WorkspaceTitle>
      </header>
      {receipt ? (
        <Alert>
          <AlertTitle>Quote accepted</AlertTitle>
          <AlertDescription>
            Quote accepted on {formatShop(receipt.accepted_at)}. Stock and
            payment are handled separately.
          </AlertDescription>
        </Alert>
      ) : declineReceipt ? (
        <Alert role="status">
          <AlertTitle>Quote declined</AlertTitle>
          <AlertDescription>
            You declined this quote on {formatShop(declineReceipt.declined_at)}.
            The shop can see your decline. Contact them if you would like a new
            offer.
          </AlertDescription>
        </Alert>
      ) : unavailable ? (
        <Alert>
          <AlertTitle>Quote link unavailable</AlertTitle>
          <AlertDescription>
            This link is not valid, has expired or was turned off by the shop.
            Ask the shop for a new quote link.
          </AlertDescription>
        </Alert>
      ) : loading ? (
        <LoadingBlock label="Loading quote" />
      ) : error ? (
        <ErrorAlert
          error={error}
          title="Quote unavailable"
          onRetry={() => {
            setLoading(true)
            setAttempt((value) => value + 1)
          }}
        />
      ) : quote ? (
        <>
          <section
            aria-label="Quote summary"
            className="flex min-w-0 flex-col gap-3 border-y py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-sm text-muted-foreground">
                <bdi>{quote.snapshot.business.display_name}</bdi> sent you a
                quote
              </p>
              <p className="text-lg font-medium tabular-nums">
                {formatMoneyIn(
                  quote.snapshot.net,
                  quote.snapshot.currency,
                  quote.location?.money_scale ?? 2
                )}
                <span className="text-sm font-normal text-muted-foreground">
                  , valid until {formatShopDay(quote.expires_at)}
                </span>
              </p>
            </div>
            {open ? (
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setValidation(null)
                    setDeclineOpen(true)
                  }}
                >
                  Decline
                </Button>
                {/* Jumps to the approval form; its Accept is the page's
                    one primary action. */}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    signerInput.current?.scrollIntoView?.({ block: "center" })
                    signerInput.current?.focus()
                  }}
                >
                  Approve
                </Button>
              </div>
            ) : null}
          </section>
          {frozenDocumentAppearance(quote) ? (
            <PaperPreview label="Quote" canvas="dots">
              <QuoteRevisionPaper quote={quote} logoSrc={logoSrc} />
            </PaperPreview>
          ) : (
            <QuoteSnapshotView quote={quote} />
          )}
          {open ? (
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                void approve()
              }}
            >
              <FieldGroup density="form-compact">
                <p className="text-sm">
                  This approval is for {quote.recipient_email} and quote version{" "}
                  {quote.revision_number}.
                </p>
                {command.error && !linkUnavailable(command.error) ? (
                  <ErrorAlert
                    error={command.error}
                    recovery={
                      command.uncertain
                        ? UNCERTAIN_OUTCOME_MESSAGE
                        : command.needsReview
                          ? "Open this link again and check the latest quote before continuing."
                          : undefined
                    }
                  />
                ) : null}
                {command.needsReview ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      if (await reloadForReview()) {
                        setConsent(false)
                        command.reviewed()
                      }
                    }}
                  >
                    Reload the quote
                  </Button>
                ) : null}
                {validation ? (
                  <p role="alert" className="text-sm text-destructive">
                    {validation}
                  </p>
                ) : null}
                <Field>
                  <FieldLabel htmlFor="customer-quote-signer">
                    Your name
                  </FieldLabel>
                  <Input
                    ref={signerInput}
                    id="customer-quote-signer"
                    autoComplete="name"
                    required
                    maxLength={160}
                    disabled={command.frozen}
                    value={signer}
                    onChange={(event) => setSigner(event.target.value)}
                  />
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    id="customer-quote-consent"
                    checked={consent}
                    disabled={command.frozen}
                    onCheckedChange={setConsent}
                  />
                  <FieldLabel htmlFor="customer-quote-consent">
                    {quote.consent_text}
                  </FieldLabel>
                </Field>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      busy || command.needsReview || declineCommand.needsReview
                    }
                    onClick={() => {
                      setValidation(null)
                      setDeclineOpen(true)
                    }}
                  >
                    Decline
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      command.pending ||
                      command.needsReview ||
                      declineCommand.pending ||
                      declineCommand.uncertain
                    }
                  >
                    {command.pending
                      ? "Sending your answer…"
                      : command.uncertain
                        ? "Try again"
                        : "Accept this quote"}
                  </Button>
                </div>
              </FieldGroup>
            </form>
          ) : pending ? (
            <Alert>
              <AlertTitle>View only</AlertTitle>
              <AlertDescription>
                To accept or decline this quote, contact the shop.
              </AlertDescription>
            </Alert>
          ) : quote.state === "declined" ? (
            <Alert>
              <AlertTitle>Quote declined</AlertTitle>
              <AlertDescription>
                This quote was declined
                {quote.declined_at
                  ? ` on ${formatShop(quote.declined_at)}`
                  : ""}
                . Ask the shop if you would like a new offer.
              </AlertDescription>
            </Alert>
          ) : (
            <Alert>
              <AlertTitle>Approval unavailable</AlertTitle>
              <AlertDescription>
                This quote {customerQuoteStateText(quote.state)}. Ask the shop
                for the next step.
              </AlertDescription>
            </Alert>
          )}
          <Dialog
            open={declineOpen}
            onOpenChange={(next) => {
              // An uncertain or pending decline keeps its review in view.
              if (!next && (declineCommand.pending || declineCommand.uncertain))
                return
              setDeclineOpen(next)
            }}
          >
            <DialogContent>
              <form
                noValidate
                className="contents"
                onSubmit={(event) => {
                  event.preventDefault()
                  void decline()
                }}
              >
                <DialogHeader>
                  <DialogTitle>Decline this quote?</DialogTitle>
                  <DialogDescription>
                    The shop will see that you declined this quote. It can no
                    longer be accepted afterwards.
                  </DialogDescription>
                </DialogHeader>
                <DialogPanel>
                  <div className="grid gap-4">
                    {declineCommand.error &&
                    !linkUnavailable(declineCommand.error) ? (
                      <ErrorAlert
                        error={declineCommand.error}
                        recovery={
                          declineCommand.uncertain
                            ? UNCERTAIN_OUTCOME_MESSAGE
                            : declineCommand.needsReview
                              ? "This quote has changed. Reload it to see the latest version."
                              : undefined
                        }
                      />
                    ) : null}
                    <Field>
                      <FieldLabel htmlFor="customer-quote-decline-reason">
                        Reason (optional)
                      </FieldLabel>
                      <Textarea
                        id="customer-quote-decline-reason"
                        value={declineReason}
                        maxLength={QUOTE_DECLINE_REASON_LIMIT}
                        disabled={declineCommand.frozen}
                        aria-describedby="customer-quote-decline-reason-hint"
                        onChange={(event) =>
                          setDeclineReason(event.target.value)
                        }
                      />
                      <FieldDescription id="customer-quote-decline-reason-hint">
                        Shared with the shop only. {declineReason.length}/
                        {QUOTE_DECLINE_REASON_LIMIT} characters.
                      </FieldDescription>
                    </Field>
                  </div>
                </DialogPanel>
                <DialogFooter>
                  {declineCommand.needsReview ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={async () => {
                        if (await reloadForReview()) {
                          declineCommand.reviewed()
                          setDeclineOpen(false)
                        }
                      }}
                    >
                      Reload the quote
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        declineCommand.pending || declineCommand.uncertain
                      }
                      onClick={() => setDeclineOpen(false)}
                    >
                      Keep reviewing
                    </Button>
                  )}
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={
                      declineCommand.pending || declineCommand.needsReview
                    }
                  >
                    {declineCommand.pending
                      ? "Sending your answer…"
                      : declineCommand.uncertain
                        ? "Try again"
                        : "Decline quote"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </>
      ) : null}
      <footer>
        <Button
          role="link"
          nativeButton={false}
          variant="link"
          render={<Link to="/login" />}
        >
          Staff sign in
        </Button>
      </footer>
    </main>
  )
}
